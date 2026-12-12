// install.test.mjs — platform detection + show/hide logic for the
// "Add to Home Screen" hint.
import test from "node:test";
import assert from "node:assert/strict";
import { detectPlatform, installSteps, shouldShowInstallHint } from "../web/js/install.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const IPAD_LEGACY = "Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15";
const IPAD_MODERN = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

test("detectPlatform: iPhone and legacy iPad are ios", () => {
  assert.equal(detectPlatform(IPHONE), "ios");
  assert.equal(detectPlatform(IPAD_LEGACY), "ios");
});

test("detectPlatform: modern iPad (Macintosh UA) needs touch points", () => {
  assert.equal(detectPlatform(IPAD_MODERN, 5), "ios");
  assert.equal(detectPlatform(IPAD_MODERN, 0), "desktop");
});

test("detectPlatform: Android and desktop", () => {
  assert.equal(detectPlatform(ANDROID), "android");
  assert.equal(detectPlatform(DESKTOP), "desktop");
  assert.equal(detectPlatform(""), "desktop");
  assert.equal(detectPlatform(undefined), "desktop");
});

test("installSteps: platform-specific instructions, empty on desktop", () => {
  assert.match(installSteps("ios"), /Share/);
  assert.match(installSteps("ios"), /Add to Home Screen/);
  assert.match(installSteps("android"), /Install app/);
  assert.equal(installSteps("desktop"), "");
});

test("shouldShowInstallHint: phones in browser, until dismissed", () => {
  assert.equal(shouldShowInstallHint({ platform: "ios", standalone: false, dismissed: false }), true);
  assert.equal(shouldShowInstallHint({ platform: "android", standalone: false, dismissed: false }), true);
  assert.equal(shouldShowInstallHint({ platform: "desktop", standalone: false, dismissed: false }), false);
});

test("shouldShowInstallHint: never when standalone or dismissed", () => {
  assert.equal(shouldShowInstallHint({ platform: "ios", standalone: true, dismissed: false }), false);
  assert.equal(shouldShowInstallHint({ platform: "android", standalone: true, dismissed: false }), false);
  assert.equal(shouldShowInstallHint({ platform: "ios", standalone: false, dismissed: true }), false);
});
