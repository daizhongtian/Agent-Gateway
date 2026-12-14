import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_DESKTOP_PREFERENCES,
  DESKTOP_PREFERENCES_FILE,
  loadDesktopPreferences,
  normalizeDesktopPreferences,
  saveDesktopPreferences,
  shouldMinimizeWindowToTray,
} from "../src/electron/desktop-preferences.js";

function temporaryUserData(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccc-desktop-preferences-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("desktop preferences default to normal window closing", () => {
  assert.deepEqual(normalizeDesktopPreferences(null), DEFAULT_DESKTOP_PREFERENCES);
  assert.deepEqual(normalizeDesktopPreferences({ minimizeToTray: "true" }), DEFAULT_DESKTOP_PREFERENCES);
  assert.deepEqual(normalizeDesktopPreferences({ minimizeToTray: true, port: 61084 }), { minimizeToTray: true, port: 61084 });
  assert.deepEqual(normalizeDesktopPreferences({ minimizeToTray: true, port: 0 }), { minimizeToTray: true, port: 4310 });
});

test("a desktop language choice survives a port change and other languages are ignored", (t) => {
  const root = temporaryUserData(t);
  for (const language of ["en", "zh"]) {
    saveDesktopPreferences(root, { language, port: 4310 });
    saveDesktopPreferences(root, { ...loadDesktopPreferences(root), port: 4312 });
    assert.equal(loadDesktopPreferences(root).language, language);
  }
  assert.deepEqual(normalizeDesktopPreferences({ language: "ko" }), DEFAULT_DESKTOP_PREFERENCES);
});

test("minimize-to-tray preferences persist and malformed files fail closed", (t) => {
  const root = temporaryUserData(t);
  assert.deepEqual(loadDesktopPreferences(root), DEFAULT_DESKTOP_PREFERENCES);
  assert.deepEqual(saveDesktopPreferences(root, { minimizeToTray: true, port: 5210 }), { minimizeToTray: true, port: 5210 });
  assert.deepEqual(loadDesktopPreferences(root), { minimizeToTray: true, port: 5210 });
  assert.equal(JSON.parse(readFileSync(path.join(root, DESKTOP_PREFERENCES_FILE), "utf8")).minimizeToTray, true);
  assert.equal(JSON.parse(readFileSync(path.join(root, DESKTOP_PREFERENCES_FILE), "utf8")).port, 5210);

  writeFileSync(path.join(root, DESKTOP_PREFERENCES_FILE), "not json", "utf8");
  assert.deepEqual(loadDesktopPreferences(root), DEFAULT_DESKTOP_PREFERENCES);
});

test("window closing minimizes only for an enabled normal user close", () => {
  const enabled = { minimizeToTray: true };
  assert.equal(shouldMinimizeWindowToTray({ preferences: enabled }), true);
  assert.equal(shouldMinimizeWindowToTray({ preferences: enabled, isQuitting: true }), false);
  assert.equal(shouldMinimizeWindowToTray({ preferences: enabled, smokeTest: true }), false);
  assert.equal(shouldMinimizeWindowToTray({ preferences: DEFAULT_DESKTOP_PREFERENCES }), false);
});

test("self-hosted address and network scope persist alongside other preferences", (t) => {
  const root = temporaryUserData(t);
  saveDesktopPreferences(root, {
    minimizeToTray: true, port: 4320,
    platformConnection: { scope: "lan", baseUrl: "https://platform.office.internal/" },
  });
  assert.deepEqual(loadDesktopPreferences(root), {
    minimizeToTray: true, port: 4320,
    platformConnection: { scope: "lan", baseUrl: "https://platform.office.internal" },
  });
  assert.equal(normalizeDesktopPreferences({
    platformConnection: { scope: "lan", baseUrl: "http://platform.office.internal" },
  }).platformConnection, undefined);
});
