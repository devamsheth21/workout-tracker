// install.js — pure helpers for the "Add to Home Screen" hint.
// No DOM, no network: unit-tested in tests/install.test.mjs.

// Which install instructions fit this device?
// "ios" | "android" | "desktop" (desktop gets no hint — home-screen
// install is a phone habit, and the card would just be noise there).
export function detectPlatform(userAgent, maxTouchPoints = 0) {
  const ua = String(userAgent || "");
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  // iPadOS 13+ reports as Macintosh; touch points give it away.
  if (/macintosh/i.test(ua) && maxTouchPoints > 1) return "ios";
  if (/android/i.test(ua)) return "android";
  return "desktop";
}

export function installSteps(platform) {
  if (platform === "ios") return "Tap Share, then “Add to Home Screen”.";
  if (platform === "android") return "Tap the ⋮ menu, then “Install app” or “Add to Home screen”.";
  return "";
}

// Show the hint only on phones, only in the browser (never once the app
// is running from the home screen), and only until dismissed.
export function shouldShowInstallHint({ platform, standalone, dismissed }) {
  if (standalone || dismissed) return false;
  return platform === "ios" || platform === "android";
}
